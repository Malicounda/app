import { AgentSynthesisDashboard } from "@/components/dashboard/ChasseSynthesisBoard";

export default function TriageDashboard() {
  return (
    <AgentSynthesisDashboard
      mode="sector"
      showAlerts={false}
      agentsLabel="Agents du triage"
    />
  );
}
