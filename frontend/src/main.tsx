import { createRoot } from 'react-dom/client';
import { App } from './App';
import './index.css';
import { installDebug } from './lib/debug';

installDebug();

createRoot(document.getElementById('root')!).render(<App />);
