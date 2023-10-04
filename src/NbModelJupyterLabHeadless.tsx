import { useState } from 'react';
import { createGlobalStyle } from 'styled-components';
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
  const [jupyterlabAppAdapter, setJupyterlabAppAdapter] = useState<JupyterLabAppAdapter>();
  const onReady = (jupyterlabAppAdapter: JupyterLabAppAdapter) => {
    setJupyterlabAppAdapter(jupyterlabAppAdapter);
  }
  return (
    <>
      {jupyterlabAppAdapter && <NbModel adapter={jupyterlabAppAdapter}/>}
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
  <Jupyter startDefaultKernel={false} disableCssLoading={true} collaborative={true}>
    <ThemeGlobalStyle />
    <JupyterLabHeadless/>
  </Jupyter>
)

export default NbModelJupyterLabHeadless;
