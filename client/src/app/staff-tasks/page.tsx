import { Suspense } from "react";
import { Metadata } from "next";
import DashboardLayout from "@/components/dashboard/DashboardLayout";
import PermissionGuard from "@/components/auth/PermissionGuard";
import StaffTaskList from "@/components/staff-tasks/StaffTaskList";

export const metadata: Metadata = {
  title: "Tasks - ImHereTravels Admin",
  description: "Follow-ups the customer portal raised for staff",
};

export default function StaffTasksPage() {
  return (
    <DashboardLayout fullWidth>
      <PermissionGuard permission="canManageBookings">
        <div className="space-y-5 px-4 py-6 sm:px-6 lg:px-8">
          <div>
            <h1 className="text-2xl font-bold text-foreground font-hk-grotesk">Tasks</h1>
            <p className="mt-1 text-base text-muted-foreground">
              Follow-ups the customer portal raised: travellers whose trip details were still incomplete at the deadline (30
              days before departure). Chase them, then mark the task done.
            </p>
          </div>
          <Suspense fallback={null}>
            <StaffTaskList />
          </Suspense>
        </div>
      </PermissionGuard>
    </DashboardLayout>
  );
}
