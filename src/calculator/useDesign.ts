import { useEffect } from 'react';
import { reloadDatabase } from '../calc/data/lookup';
import { validateSaveOverrides } from '../calc/components/overlays/SavesOverlay/savesOverlayStore';
import { batchSaveDataOverrides, getDataOverrides } from '../calc/persistence/idb';
import { applySaveSettings, deserializeCanvas, serializeCanvas } from '../calc/persistence/transformer';
import { reportVersionConversion, switchGameVersion } from '../calc/services/gameVersionSwitch';
import { useDataStore } from '../calc/stores/useDataStore';
import { useFlowStore } from '../calc/stores/useFlowStore';
import { useGlobalSettingsStore } from '../calc/stores/useGlobalSettingsStore';
import { isTutorialActive } from '../calc/stores/useTutorialStore';
import { useUIStore } from '../calc/stores/useUIStore';
import { convertGraphToGameVersion } from '../calc/utils/graphGameVersion';

type Overrides = Awaited<ReturnType<typeof getDataOverrides>>;
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const plain = (list: Overrides): Overrides => list.map(({ id, data }) => ({ id, data }));

/** Takes the place of the calculator's own automatic saving: the open design is what it shows and saves. */
export function useAutosave(): void {
  useEffect(() => { void connect(); }, []);
}

let connected = false;
async function connect() {
  const host = window.parent.industrialistPlanner, design = decodeURIComponent(location.hash.slice(1));
  if (connected || !host || window.parent === window) return;
  connected = true;
  let overrides: Overrides = [];
  try {
    const save = JSON.parse(await host.open(design)) as { dataOverrides?: Overrides };
    overrides = await customData(save.dataOverrides ?? []);
    const { nodes, edges, globalSettings } = deserializeCanvas(save, overrides);
    const version = globalSettings?.gameVersion ?? '1.0';
    const conversion = convertGraphToGameVersion(nodes, edges, version);
    applySaveSettings(globalSettings);
    useFlowStore.getState().setNodesAndEdges(conversion.nodes, conversion.edges, { recordHistory: false, resetHistory: true });
    void reportVersionConversion(conversion, version, 'Import the original file again if you need them.');
  } catch (e) {
    // Nothing is handed back from here on, so the stored design stays as it is.
    host.failed(`The calculator could not open this design. It was left untouched. ${message(e)}`);
    return;
  }

  const text = () => { const { nodes, edges } = useFlowStore.getState(); return JSON.stringify(serializeCanvas(nodes, edges, overrides)); };
  let last = '', timer: ReturnType<typeof setTimeout> | undefined, complained = false;
  try { last = text(); } catch { /* Reported on the first change. */ }
  const flush = () => {
    clearTimeout(timer);
    // A tutorial works on a canvas of its own.
    if (isTutorialActive()) return;
    try {
      const now = text();
      if (now !== last) host.changed(design, (last = now));
      complained = false;
    } catch (e) {
      if (!complained) host.failed(`The last change in the calculator could not be saved. ${message(e)}`);
      complained = true;
    }
  };
  const later = () => { clearTimeout(timer); timer = setTimeout(flush, 300); };
  useFlowStore.subscribe((s) => ({ nodes: s.nodes, edges: s.edges }), later, { equalityFn: (a, b) => a.nodes === b.nodes && a.edges === b.edges });
  useGlobalSettingsStore.subscribe(later);
  useDataStore.subscribe((s, old) => {
    if (s.dbVersion !== old.dbVersion) void getDataOverrides().then((list) => { overrides = plain(list); later(); }, (e: unknown) => host.failed(`Your custom data could not be read. ${message(e)}`));
  });
  useUIStore.getState().setAutosaveLoaded();
  host.ready(design, { flush, switchVersion: async (version) => { await switchGameVersion(version as Parameters<typeof switchGameVersion>[0]); flush(); } });
}

/** Custom data is shared by all designs. Data that comes with a design is only added when the user agrees. */
async function customData(own: Overrides): Promise<Overrides> {
  const stored = plain(await getDataOverrides()), known = new Map(stored.map((o) => [o.id, JSON.stringify(o.data)]));
  const added = own.filter((o) => known.get(o.id) !== JSON.stringify(o.data));
  if (!added.length) return stored;
  const { valid, errorMessages } = validateSaveOverrides(own);
  if (!valid) throw new Error(`Its custom data is damaged: ${errorMessages[0]}`);
  const agreed = await useUIStore.getState().confirm({
    title: 'CUSTOM DATA', message: `This design uses custom data that this browser does not have (${added.length} ${added.length === 1 ? 'entry' : 'entries'}). Custom data applies to all your designs.\n\nWithout it, some recipes may be missing here.`,
    confirmLabel: 'ADD THE DATA', cancelLabel: 'OPEN WITHOUT IT', intent: 'info',
  });
  if (!agreed) return stored;
  if (!(await batchSaveDataOverrides(added))) throw new Error('Its custom data could not be stored.');
  await reloadDatabase();
  useDataStore.setState((s) => ({ dbVersion: s.dbVersion + 1 }));
  return plain(await getDataOverrides());
}
