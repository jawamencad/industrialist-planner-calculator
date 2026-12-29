// @ts-nocheck
// Copied from the Industrialist Calculator (MIT) by tools/import-engine.mjs. Do not edit here.
import { GenericDataList } from '../shared/GenericDataList';

interface MachinesListProps {
  selectedMachineId: string | null;
  onSelectMachine: (id: string | null) => void;
}

export function MachinesList({ selectedMachineId, onSelectMachine }: MachinesListProps) {
  return (
    <GenericDataList type="machine" selectedId={selectedMachineId} onSelect={onSelectMachine} />
  );
}
