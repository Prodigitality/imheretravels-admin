import { Metadata } from "next";
import DashboardLayout from "@/components/dashboard/DashboardLayout";
import TermsEditor from "@/components/content/TermsEditor";

export const metadata: Metadata = {
  title: "Terms & Conditions - ImHereTravels Admin",
  description: "Edit and publish the website Terms & Conditions",
};

export default function TermsAndConditionsPage() {
  return (
    <DashboardLayout>
      <TermsEditor />
    </DashboardLayout>
  );
}
