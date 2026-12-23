import type { Metadata } from "next";
import OpsWorkspace from "./workspace";
export const metadata: Metadata = {
  title: "Gysm Ops | جيسم أوبس",
  description: "Bilingual UAE SME operations and human approval prototype",
  robots: { index: false, follow: false },
};
export default function OpsPage() {
  return <OpsWorkspace />;
}
