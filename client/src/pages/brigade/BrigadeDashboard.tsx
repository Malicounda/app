import { AgentSynthesisDashboard } from "@/components/dashboard/ChasseSynthesisBoard";

export default function BrigadeDashboard() {
  return (
    <AgentSynthesisDashboard
      mode="sector"
      showAlerts={false}
      agentsLabel="Agents de la brigade"
    />
  );
}
