import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <main className="min-h-screen bg-[#111111] p-8 text-[#F2F2F2]">
      <h1 className="text-2xl font-semibold">JobPilot PH</h1>
      <p className="mt-2 text-[#A6A6A6]">The interface arrives in Phase 6.</p>
    </main>
  </StrictMode>,
);
