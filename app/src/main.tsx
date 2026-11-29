import React from 'react';
import ReactDOM from 'react-dom/client';
import { App } from './App';
import { indexedDbDocStore, openStartup } from './storage';
import './styles.css';

function localStore(): Storage | null {
  try { return window.localStorage; } catch { return null; }
}

// 자동 저장본은 IndexedDB에 있어 비동기로 읽는다. 읽은 뒤에 편집기를 그린다.
void openStartup(indexedDbDocStore(), localStore()).then((startup) => {
  ReactDOM.createRoot(document.getElementById('root')!).render(<React.StrictMode><App startup={startup} /></React.StrictMode>);
});
