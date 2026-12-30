import React, { Suspense } from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import { installThemeTokenSync } from './themeSync'
import { installReducedTransparencySync } from './reducedTransparency'
import './index.css'

// Apply the active Space's resolved theme tokens (accent + surfaces) at the
// document root before the first render, in every view (shell + overlays).
installThemeTokenSync()
// Honor the OS reduced-transparency preference before paint; the manual
// Settings toggle is layered in once the snapshot settings arrive.
installReducedTransparencySync()

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <Suspense fallback={null}>
      <App />
    </Suspense>
  </React.StrictMode>
)
