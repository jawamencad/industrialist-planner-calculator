// The Industrialist Calculator as a page inside the planner.
import { ReactFlowProvider } from '@xyflow/react';
import { createRoot } from 'react-dom/client';
import '../calc/index.css';
import { FlowCanvas } from '../calc/components/canvas/FlowCanvas';
import { ConfirmDialog } from '../calc/components/shared/ConfirmDialog';
import { ErrorBoundary } from '../calc/components/shared/ErrorBoundary';
import { initializeDatabase } from '../calc/data/lookup';
import { initializeStoredTheme } from '../calc/theme/themeManager';
import { isTutorialActive, useTutorialStore } from '../calc/stores/useTutorialStore';

if (window.parent === window) location.replace('./');
else {
  // New visitors are asked whether they want the tutorial. After it, or without it, the planner shows its banner.
  const through = () => { if (!isTutorialActive()) window.parent.industrialistPlanner?.welcome(); };
  window.addEventListener('first-visit-answered', through);
  useTutorialStore.subscribe((s, old) => { if (old.activeTutorialId && !s.activeTutorialId) through(); });
  window.addEventListener('first-tutorial-finished', () => window.parent.industrialistPlanner?.tutorialDone());
  initializeStoredTheme();
  initializeDatabase().then(
    () => createRoot(document.getElementById('root')!).render(<ErrorBoundary><ReactFlowProvider><FlowCanvas /><ConfirmDialog /></ReactFlowProvider></ErrorBoundary>),
    (e: unknown) => window.parent.industrialistPlanner?.failed(`The calculator could not be loaded. ${e instanceof Error ? e.message : String(e)}`),
  );
}
