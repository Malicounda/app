import { FormControl } from "@/components/ui/form";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useAgentGrades } from "@/hooks/useAgentGrades";

interface AgentGradeSelectProps {
  value?: string;
  onChange: (value: string) => void;
  placeholder?: string;
  disabled?: boolean;
  withFormControl?: boolean;
  id?: string;
}

/**
 * Sélecteur dynamique de grade d'agent alimenté par `/api/agent-grades`.
 * Conserve une entrée de secours si une fiche pré-remplie contient un grade historique.
 */
export function AgentGradeSelect({
  value = "",
  onChange,
  placeholder = "Sélectionner un grade",
  disabled = false,
  withFormControl = true,
  id,
}: AgentGradeSelectProps) {
  const { grades, isLoading } = useAgentGrades();
  const trimmedValue = String(value || "").trim();

  // Aligner sur la casse exacte du référentiel si une correspondance existe
  const matchedOption = grades.find(
    (g) => g.label.trim().toLowerCase() === trimmedValue.toLowerCase(),
  );
  const selectValue = matchedOption ? matchedOption.label : trimmedValue;
  const hasUnknownValue = Boolean(trimmedValue) && !matchedOption;

  const trigger = (
    <SelectTrigger id={id}>
      <SelectValue
        placeholder={
          isLoading && grades.length === 0 ? "Chargement des grades..." : placeholder
        }
      />
    </SelectTrigger>
  );

  return (
    <Select
      value={selectValue}
      onValueChange={onChange}
      disabled={disabled}
    >
      {withFormControl ? <FormControl>{trigger}</FormControl> : trigger}
      <SelectContent>
        {hasUnknownValue && (
          <SelectItem value={trimmedValue}>{trimmedValue}</SelectItem>
        )}
        {grades.map((grade) => (
          <SelectItem key={grade.id} value={grade.label}>
            {grade.label}
          </SelectItem>
        ))}
        {!isLoading && grades.length === 0 && !hasUnknownValue && (
          <SelectItem value="Garde forestier">Garde forestier</SelectItem>
        )}
      </SelectContent>
    </Select>
  );
}
