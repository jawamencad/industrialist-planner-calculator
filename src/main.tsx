import { createRoot } from 'react-dom/client';
import { App } from './App';
import './calc/index.css';
import './index.css';
import { startTheme } from './ui/theme';

startTheme();

createRoot(document.getElementById('root')!).render(<App />);
