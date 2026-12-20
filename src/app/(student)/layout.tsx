import { Sidebar } from "@/components/layout/Sidebar";
import { RoleGuard } from "@/components/layout/RoleGuard";
import { ExamGate } from "@/components/test/ExamGate";
import { OfflineSync } from "@/components/test/OfflineSync";

export default function StudentLayout({ children }: { children: React.ReactNode }) {
  return (
    <RoleGuard allowedRoles={["STUDENT"]}>
      <div className="flex min-h-screen">
        <Sidebar />
        <OfflineSync />
        <main className="ml-64 flex-1 bg-secondary/30 p-6">
          <ExamGate>{children}</ExamGate>
        </main>
      </div>
    </RoleGuard>
  );
}
