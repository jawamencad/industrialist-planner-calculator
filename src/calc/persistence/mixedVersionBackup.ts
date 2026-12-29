// @ts-nocheck
// Copied from the Industrialist Calculator (MIT) by tools/import-engine.mjs. Do not edit here.
import type { SaveData } from '../types/saves';
import { nextSaveId } from '../utils/idGenerator';
import { saveSave } from './idb';

/**
 * Keeps an untouched copy of a canvas that mixed game versions, before it is brought to one version.
 * Throws when the copy cannot be stored, so callers never drop recipes without a backup.
 */
export async function backUpMixedVersionSave(data: SaveData): Promise<string> {
  const timestamp = Date.now();
  const name = `Mixed-version backup ${new Date(timestamp).toLocaleString()}`;
  const stored = await saveSave({ id: nextSaveId(), name, timestamp, data });
  if (!stored) {
    throw new Error(
      'This canvas mixes V1.0 and V1.1 recipes and a backup copy could not be stored in Saves.',
    );
  }
  return name;
}
