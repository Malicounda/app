import { AgentSynthesisDashboard } from "@/components/dashboard/ChasseSynthesisBoard";

export default function PosteControlDashboard() {
  return (
    <AgentSynthesisDashboard
      mode="sector"
      showAlerts={false}
      agentsLabel="Agents du poste"
    />
  );
}
