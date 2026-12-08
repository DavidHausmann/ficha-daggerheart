import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { installAriaValidation } from './forms';
import './styles.css';

installAriaValidation();
createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
