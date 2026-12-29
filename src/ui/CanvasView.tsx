import { useEffect, useRef } from 'react';
import { Scene } from '../canvas/scene';
import { usePlanner } from '../state/store';
import { Tooltip } from './Tooltip';

export function CanvasView() {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const scene = new Scene(host.current!);
    scene.start().catch((e: unknown) => usePlanner.getState().notify(`The grid could not be drawn. ${e instanceof Error ? e.message : String(e)}`, true));
    return () => scene.destroy();
  }, []);
  return <><div className="canvas" ref={host} /><Tooltip /></>;
}
