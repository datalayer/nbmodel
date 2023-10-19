/// <reference types="webpack-env" />

import { createRoot } from 'react-dom/client';
import NbModelJupyterLabHeadless from './NbModelJupyterLabHeadless';

import "./../style/index.css";

const div = document.createElement('div');
document.body.appendChild(div);
const root = createRoot(div)

if (module.hot) {
  module.hot.accept('./NbModelJupyterLabHeadless', () => {
    const NbModelJupyterLabHeadless = require('./NbModelJupyterLabHeadless').default;
    root.render(<NbModelJupyterLabHeadless/>);
  })
}

root.render(<NbModelJupyterLabHeadless/>);
