import { Suspense } from "react";
import { Metadata } from "next";
import DashboardLayout from "@/components/dashboard/DashboardLayout";
import PermissionGuard from "@/components/auth/PermissionGuard";
import PrivacyRequestList from "@/components/privacy-requests/PrivacyRequestList";

export const metadata: Metadata = {
  title: "Privacy Requests - ImHereTravels Admin",
  description: "Requests customers made about their data in the portal",
};

export default function PrivacyRequestsPage() {
  return (
    <DashboardLayout fullWidth>
      <PermissionGuard permission="canManageUsers">
        <div className="space-y-5 px-4 py-6 sm:px-6 lg:px-8">
          <div>
            <h1 className="text-2xl font-bold text-foreground font-hk-grotesk">Privacy Requests</h1>
            <p className="mt-1 text-base text-muted-foreground">
              Requests customers made about their data in the portal: corrections, pausing or objecting to a use, deleting data
              outside their account. Each has a reference (PR-…) and a reply date 30 days after it arrived. Reply by email, then
              record the outcome here. Data downloads are listed under Closed as a record.
            </p>
          </div>
          <Suspense fallback={null}>
            <PrivacyRequestList />
          </Suspense>
        </div>
      </PermissionGuard>
    </DashboardLayout>
  );
}
