import { useState } from 'react';
import { createGlobalStyle } from 'styled-components';
import { JupyterLab } from '@jupyterlab/application';
import { Jupyter, JupyterLabApp, JupyterLabAppAdapter } from '@datalayer/jupyter-react';
import NbModel from './NbModel';

import * as lightThemeExtension from '@jupyterlab/theme-light-extension';
import * as collaborationExtension from '@jupyter/collaboration-extension';
import * as nbmodelExtension from './jupyterlab/index';

const ThemeGlobalStyle = createGlobalStyle<any>`
  body {
    background-color: white !important;
  }
`

const JupyterLabHeadless = () => {
  const [jupyterlab, setJupyterlab] = useState<JupyterLab>();
  const onReady = (jupyterlabAppAdapter: JupyterLabAppAdapter) => {
    setJupyterlab(jupyterlabAppAdapter.jupyterlab);
  }
  return (
    <>
      {jupyterlab && <NbModel jupyterFrontEnd={jupyterlab}/>}
      <JupyterLabApp
        extensions={[
          lightThemeExtension,
          collaborationExtension,
          nbmodelExtension,
        ]}
        headless={true}
        onReady={onReady}
      />
    </>
  )
}

export const NbModelJupyterLabHeadless = () => (
  <Jupyter startDefaultKernel={false} disableCssLoading={true}>
    <ThemeGlobalStyle />
    <JupyterLabHeadless/>
  </Jupyter>
)

export default NbModelJupyterLabHeadless;
