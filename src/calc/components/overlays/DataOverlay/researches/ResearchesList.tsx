// @ts-nocheck
// Copied from the Industrialist Calculator (MIT) by tools/import-engine.mjs. Do not edit here.
import { GenericDataList } from '../shared/GenericDataList';

interface ResearchesListProps {
  selectedResearchId: string | null;
  onSelectResearch: (id: string | null) => void;
}

export function ResearchesList({ selectedResearchId, onSelectResearch }: ResearchesListProps) {
  return (
    <GenericDataList type="research" selectedId={selectedResearchId} onSelect={onSelectResearch} />
  );
}
