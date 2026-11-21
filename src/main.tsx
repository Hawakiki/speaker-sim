import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { EditorEntry } from './editor/EditorEntry.tsx'

// 주소에 ?editor 가 있으면 3D 에디터
const isEditor = new URLSearchParams(window.location.search).has('editor')

createRoot(document.getElementById('root')!).render(<StrictMode>{isEditor ? <EditorEntry /> : <App />}</StrictMode>)
