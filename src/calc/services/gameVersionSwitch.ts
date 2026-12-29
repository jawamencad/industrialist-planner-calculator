// @ts-nocheck
// Copied from the Industrialist Calculator (MIT) by tools/import-engine.mjs. Do not edit here.
import type { GameVersion } from '../data/gameVersions';
import { useDashboardStore } from '../stores/useDashboardStore';
import { useFlowStore } from '../stores/useFlowStore';
import { useGlobalSettingsStore } from '../stores/useGlobalSettingsStore';
import { useUIStore } from '../stores/useUIStore';
import {
  convertGraphToGameVersion,
  describeGraphLosses,
  losesGraphData,
  type GraphVersionConversion,
} from '../utils/graphGameVersion';

/**
 * Switches the whole calculator to one game version as a single undo step.
 * Asks first when recipes or connections would be lost. Returns false when nothing changed.
 */
export async function switchGameVersion(targetVersion: GameVersion): Promise<boolean> {
  if (useGlobalSettingsStore.getState().settings.gameVersion === targetVersion) return false;

  const before = useFlowStore.getState();
  const preview = convertGraphToGameVersion(before.nodes, before.edges, targetVersion);
  if (losesGraphData(preview)) {
    const confirmed = await useUIStore.getState().confirm({
      title: `SWITCH TO V${targetVersion}?`,
      message: `V${targetVersion} does not have everything on this canvas. Switching removes:\n\n${describeGraphLosses(preview)}\n\nYou can undo the switch.`,
      confirmLabel: `SWITCH TO V${targetVersion}`,
      cancelLabel: 'STAY',
      intent: 'info',
    });
    if (!confirmed) return false;
  }

  const flowStore = useFlowStore.getState();
  const conversion =
    flowStore.nodes === before.nodes && flowStore.edges === before.edges
      ? preview
      : convertGraphToGameVersion(flowStore.nodes, flowStore.edges, targetVersion);
  flowStore.runTransaction(() => {
    useGlobalSettingsStore.getState().setGameVersion(targetVersion);
    if (conversion.nodes !== flowStore.nodes) {
      flowStore.setNodesAndEdges(conversion.nodes, conversion.edges);
    }
  });
  useDashboardStore.getState().recompute();
  return true;
}

/** Tells the user what was left out when a save with mixed versions was brought to one version. */
export async function reportVersionConversion(
  conversion: GraphVersionConversion,
  targetVersion: GameVersion,
  whereOriginalIs: string,
): Promise<void> {
  if (!losesGraphData(conversion)) return;
  await useUIStore.getState().confirm({
    title: `CONVERTED TO V${targetVersion}`,
    message: `A canvas can only use one game version. These do not exist in V${targetVersion} and were left out:\n\n${describeGraphLosses(conversion)}\n\n${whereOriginalIs}`,
    confirmLabel: 'OK',
    showCancel: false,
    intent: 'info',
  });
}
