///<reference types="webpack-env" />

import { createRoot } from 'react-dom/client';
import NbModelJupyterLab from './NbModelJupyterLab';

const div = document.createElement('div');
document.body.appendChild(div);
const root = createRoot(div)

if (module.hot) {
  module.hot.accept('./NbModelJupyterLab', () => {
    const NbModelJupyterLab = require('./NbModelJupyterLab').default;
    root.render(<NbModelJupyterLab/>);
  })
}

root.render(<NbModelJupyterLab/>);
