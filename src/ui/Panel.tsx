import { ChevronDown, type LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';

/** A part of a side panel with a heading that folds it, like the panels of the calculator. */
export const Panel = ({ title, Icon, label, children }: { title: ReactNode; Icon: LucideIcon; label?: string; children: ReactNode }) => (
  <details className="panel" open aria-label={label}>
    <summary><Icon size={14} />{title}<ChevronDown size={14} className="fold" /></summary>
    <div className="panel-body">{children}</div>
  </details>
);
