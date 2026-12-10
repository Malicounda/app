import { AgentSynthesisDashboard } from "@/components/dashboard/ChasseSynthesisBoard";

export default function SousSecteurDashboard() {
  return (
    <AgentSynthesisDashboard
      mode="sector"
      showAlerts={false}
      agentsLabel="Agents du sous-secteur"
    />
  );
}
