import { Metadata } from "next";
import DashboardLayout from "@/components/dashboard/DashboardLayout";
import SaleReport from "@/components/reports/SaleReport";

export const metadata: Metadata = {
  title: "Sale report - ImHereTravels Admin",
  description: "Live sale results: slots, reservations, deposits and unpaid holds",
};

export default function SaleReportPage() {
  return (
    <DashboardLayout>
      <SaleReport />
    </DashboardLayout>
  );
}
