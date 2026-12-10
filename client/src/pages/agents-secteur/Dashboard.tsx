import { AgentSynthesisDashboard } from "@/components/dashboard/ChasseSynthesisBoard";

export default function SectorDashboard() {
  return (
    <AgentSynthesisDashboard
      mode="sector"
      showAlerts={false}
      enableSpeciesGraph={true}
    />
  );
}
