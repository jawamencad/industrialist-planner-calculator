// @ts-nocheck
// Copied from the Industrialist Calculator (MIT) by tools/import-engine.mjs. Do not edit here.
import { useEffect, useState } from 'react';
import type { GameVersion } from '../../data/gameVersions';
import { switchGameVersion } from '../../services/gameVersionSwitch';
import { useDataStore } from '../../stores/useDataStore';
import { useGlobalSettingsStore } from '../../stores/useGlobalSettingsStore';
import { useTutorialStore } from '../../stores/useTutorialStore';
import { GAME_VERSIONS } from '../../types/globalSettings';
import styles from './GameVersionSwitch.module.css';

export function GameVersionSwitch() {
  const gameVersion = useGlobalSettingsStore((s) => s.settings.gameVersion);
  const isTutorialRunning = useTutorialStore((s) => !!s.activeTutorialId);
  const [isSwitching, setIsSwitching] = useState(false);

  useEffect(() => {
    useDataStore.getState().setDataOverlayVersion(gameVersion);
  }, [gameVersion]);

  const handleSwitch = async (version: GameVersion) => {
    setIsSwitching(true);
    try {
      await switchGameVersion(version);
    } finally {
      setIsSwitching(false);
    }
  };

  return (
    <div className={styles['version-switch']} role="group" aria-label="Game version">
      <span className={styles['version-switch-label']}>Game Version</span>
      <div className={styles['version-switch-options']}>
        {GAME_VERSIONS.map((version) => {
          const isActive = version.id === gameVersion;
          return (
            <button
              key={version.id}
              type="button"
              className={`${styles['version-switch-option']} ${isActive ? styles['is-active'] : ''}`}
              aria-pressed={isActive}
              disabled={isTutorialRunning || isSwitching}
              title={`Use only ${version.label} recipes, machines and products`}
              onClick={() => void handleSwitch(version.id)}
            >
              {version.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}
