import { useEffect } from 'react';
import { usePlanner, type Tool } from './state/store';
import { useOptimize } from './state/optimize';
import { BuildGuide } from './ui/BuildGuide';
import { BuildList } from './ui/BuildList';
import { Calculator } from './ui/Calculator';
import { CanvasView } from './ui/CanvasView';
import { Inspector } from './ui/Inspector';
import { Optimize } from './ui/Optimize';
import { Palette } from './ui/Palette';
import { PortEditor } from './ui/PortEditor';
import { Toolbar, ToolOptions } from './ui/Toolbar';
import { Tray } from './ui/Tray';
import { Tour } from './ui/Tour';
import { Welcome } from './ui/Welcome';

const HINT: Record<Tool, string> = {
  select: 'Click to select, drag to move. Shift + drag selects an area.',
  place: 'Click to place. R turns. Esc or right click stops.',
  pipe: 'Drag to draw. R bends the other way.',
  connect: 'Drag from one node to another to connect them. Do it again to disconnect them. Drag an arrow to move its nearer end. Right click an arrow to remove it.',
  wire: 'Click a power node, then another. Click a pole anywhere.',
  paint: 'Click a pipe to color it, or drag over several. Right click stops.',
  lock: 'Drag over an area to lock it. Click a locked area to unlock it.',
};

function StatusBar() {
  const tool = usePlanner((s) => s.tool), hover = usePlanner((s) => s.hover);
  return <footer className="statusbar"><span>{HINT[tool]}</span><span>{hover}</span></footer>;
}

function Notice() {
  const notice = usePlanner((s) => s.notice), dismiss = usePlanner((s) => s.dismiss);
  useEffect(() => {
    if (!notice || notice.error) return;
    const t = setTimeout(dismiss, 6000);
    return () => clearTimeout(t);
  }, [notice, dismiss]);
  return notice && <div className={notice.error ? 'notice error' : 'notice'} role={notice.error ? 'alert' : 'status'}>{notice.text}<button onClick={dismiss} aria-label="Dismiss">✕</button></div>;
}

export function App() {
  const ready = usePlanner((s) => s.ready), view = usePlanner((s) => s.view), guide = usePlanner((s) => s.guide), optimizing = useOptimize((s) => s.open);
  useEffect(() => { void usePlanner.getState().start(); }, []);
  return (
    <div className="app">
      {ready ? <>
        <Toolbar />
        <Calculator />
        {view === 'calculator' ? <BuildList /> : <><Palette /><main><CanvasView /><ToolOptions /><Tray /></main>{optimizing ? <Optimize /> : guide ? <BuildGuide /> : <Inspector />}<StatusBar /><PortEditor /></>}
        <Welcome />
        <Tour />
      </> : <p className="loading">Loading...</p>}
      <Notice />
    </div>
  );
}
