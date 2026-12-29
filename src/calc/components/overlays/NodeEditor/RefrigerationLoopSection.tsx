// @ts-nocheck
// Copied from the Industrialist Calculator (MIT) by tools/import-engine.mjs. Do not edit here.
import { useContext, useState } from 'react';
import type { GameVersion } from '../../../data/gameVersions';
import { getMachineName, getProductName, getRecipe } from '../../../data/lookup';
import { buildLoopGraph, type LoopGraph } from '../../../refrigeration/loopGraph';
import {
  findLoopOptions,
  sizeLoop,
  type LoopOption,
  type LoopPlantContext,
} from '../../../refrigeration/loopOptions';
import { getCoolantHandleIds, placeLoop } from '../../../refrigeration/placeLoop';
import { useFlowResultStore } from '../../../stores/useFlowResultStore';
import { useFlowStore } from '../../../stores/useFlowStore';
import { useGlobalSettingsStore } from '../../../stores/useGlobalSettingsStore';
import { isTutorialActive } from '../../../stores/useTutorialStore';
import type { RecipeNodeType } from '../../../types/nodes';
import type { RefrigerationLoopDefinition, SpecialRecipe } from '../../../types/specialRecipes';
import { buildHandleId } from '../../../utils/idGenerator';
import { createMachineCountConstraint } from '../../../utils/machineCountConstraint';
import { ceilMachineCount, roundTo } from '../../../utils/precision';
import { cleanMachineCount } from '../../../utils/recipeComputation';
import { clampHandleOrder } from './nodeEditorHandles';
import { NodeEditorContext, useNodeEditorStore } from './NodeEditorContext';
import styles from './NodeEditor.module.css';

interface RefrigerationLoopSectionProps {
  specialRecipe: SpecialRecipe;
  definition: RefrigerationLoopDefinition;
  nodeId: string;
  gameVersion: GameVersion;
  onClose: () => void;
}

interface FoundLoops {
  key: string;
  options: LoopOption[];
}

function describeStages(option: LoopOption, gameVersion: GameVersion): string {
  const counts = new Map<string, number>();
  for (const gas of option.plan.stages) {
    counts.set(gas.productId, (counts.get(gas.productId) ?? 0) + 1);
  }
  return [...counts]
    .map(([productId, count]) => `${count} ${getProductName(productId, gameVersion)}`)
    .join(' + ');
}

function countMachines(loop: LoopGraph, gameVersion: GameVersion): [string, number][] {
  const counts = new Map<string, number>();
  for (const { data } of loop.nodes) {
    const recipe = getRecipe(data.recipeId, gameVersion);
    if (!recipe) continue;
    const name = getMachineName(recipe.machine_id, gameVersion);
    counts.set(name, (counts.get(name) ?? 0) + ceilMachineCount(data.machineCount));
  }
  return [...counts];
}

export function RefrigerationLoopSection({
  specialRecipe,
  definition,
  nodeId,
  gameVersion,
  onClose,
}: RefrigerationLoopSectionProps) {
  const store = useContext(NodeEditorContext);
  const settings = useNodeEditorStore((s) => s.settings);
  const machineCount = useNodeEditorStore((s) => s.machineCount);
  const globalSettings = useGlobalSettingsStore((s) => s.settings);
  const node = useFlowStore((s) => s.nodesMap.get(nodeId)) as RecipeNodeType | undefined;
  const edges = useFlowStore((s) => s.edges);
  const connectedFeedTemperature = useFlowResultStore(
    (s) => s.inputTemps[nodeId]?.[definition.feedInputIndex],
  );
  const [found, setFound] = useState<FoundLoops | null>(null);
  const [selectedIndex, setSelectedIndex] = useState(0);

  if (!node || isTutorialActive()) return null;

  const feedHandleId = buildHandleId(nodeId, 'input', definition.feedInputIndex);
  const feedTemperature = edges.some((edge) => edge.targetHandle === feedHandleId)
    ? connectedFeedTemperature
    : undefined;
  const coolantHandleIds = getCoolantHandleIds(nodeId, definition);
  const hasCoolantConnection = edges.some(
    (edge) =>
      coolantHandleIds.includes(edge.sourceHandle ?? '') ||
      coolantHandleIds.includes(edge.targetHandle ?? ''),
  );
  const context: LoopPlantContext = {
    node: { ...node, data: { ...node.data, machineCount, settings } },
    definition,
    gameVersion,
    globalSettings,
    feedTemperature,
  };
  const feedTemperatureSetting = specialRecipe.thermal?.inlets[definition.feedInputIndex];
  const key = JSON.stringify([
    settings[definition.targetTemperatureSetting],
    feedTemperature ?? (feedTemperatureSetting ? settings[feedTemperatureSetting] : null),
  ]);
  const options = found?.key === key ? found.options : null;

  if (!options) {
    return (
      <div className={styles['node-editor-group']}>
        <label>Refrigeration loop</label>
        <button
          className={styles['node-editor-btn-secondary']}
          onClick={() => {
            setFound({ key, options: findLoopOptions(context) });
            setSelectedIndex(0);
          }}
        >
          Find loops for this temperature
        </button>
      </div>
    );
  }

  const option = options[selectedIndex];
  if (!option) {
    return (
      <div className={styles['node-editor-group']}>
        <label>Refrigeration loop</label>
        <div className={styles['node-editor-description']}>
          No loop can hold this target temperature.
        </div>
      </div>
    );
  }

  const requestedFeed = Number(
    settings[definition.feedFlowSetting] ??
      specialRecipe.settings[definition.feedFlowSetting]?.default,
  );
  const sized = machineCount > 0 ? sizeLoop(context, option, requestedFeed) : null;
  const loop = sized
    ? buildLoopGraph({ node: context.node, definition, gameVersion }, option.plan, sized.scale)
    : null;
  const gases = definition.refrigerants.filter((gas) =>
    options.some((entry) => entry.refrigerant.productId === gas.productId),
  );

  const handleBuild = () => {
    if (!sized || !loop || !store) return;
    const flowStore = useFlowStore.getState();
    const { inputs, outputs, constraintMode } = store.getState();
    const placed = placeLoop(
      flowStore.nodes,
      flowStore.edges,
      nodeId,
      {
        machineCount: cleanMachineCount(machineCount),
        machineCountConstraint: createMachineCountConstraint(constraintMode, machineCount),
        inputOrder: clampHandleOrder(inputs, specialRecipe.base.inputs.length),
        outputOrder: clampHandleOrder(outputs, specialRecipe.base.outputs.length),
        settings: sized.settings,
      },
      definition,
      loop,
    );
    if (!placed) return;
    flowStore.runTransaction(() => flowStore.setNodesAndEdges(placed.nodes, placed.edges));
    onClose();
  };

  return (
    <>
      <div className={styles['node-editor-group']}>
        <label htmlFor="refrigeration-gas">Loop coolant</label>
        <select
          id="refrigeration-gas"
          className={styles['node-editor-input']}
          value={option.refrigerant.productId}
          onChange={(event) =>
            setSelectedIndex(
              options.findIndex((entry) => entry.refrigerant.productId === event.target.value),
            )
          }
        >
          {gases.map((gas) => (
            <option key={gas.productId} value={gas.productId}>
              {getProductName(gas.productId, gameVersion)}
            </option>
          ))}
        </select>
      </div>
      <div className={styles['node-editor-group']}>
        <label htmlFor="refrigeration-stages">Turbo expander stages</label>
        <select
          id="refrigeration-stages"
          className={styles['node-editor-input']}
          value={selectedIndex}
          onChange={(event) => setSelectedIndex(Number(event.target.value))}
        >
          {options.map((entry, index) =>
            entry.refrigerant.productId === option.refrigerant.productId ? (
              <option key={index} value={index}>
                {`${describeStages(entry, gameVersion)}: ${roundTo(entry.coolantTemperature, 1)}°C, up to ${Math.floor(entry.maximumFeed)} L/s of gas`}
              </option>
            ) : null,
          )}
        </select>
      </div>
      {loop && sized && (
        <div className={styles['node-editor-description']}>
          {countMachines(loop, gameVersion).map(([name, count]) => (
            <div key={name}>{`${count} × ${name}`}</div>
          ))}
          {sized.feed < requestedFeed && (
            <div>{`Target gas flow will be lowered to ${roundTo(sized.feed, 1)} L/s.`}</div>
          )}
          {hasCoolantConnection && (
            <div>Current coolant connections will be replaced. Their machines stay.</div>
          )}
        </div>
      )}
      <button className={styles['node-editor-btn-primary']} disabled={!loop} onClick={handleBuild}>
        Build loop
      </button>
    </>
  );
}
