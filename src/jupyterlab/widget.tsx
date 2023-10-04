import { JupyterFrontEnd, JupyterLab } from '@jupyterlab/application';
import { JupyterLabAppAdapter } from '@datalayer/jupyter-react';
import { ReactWidget } from '@jupyterlab/apputils';
import NbModel from '../NbModel';

export class NbModelWidget extends ReactWidget {
  private _app: JupyterFrontEnd;
  constructor(app: JupyterFrontEnd) {
    super();
    this._app = app;
    this.addClass('dla-Container');
  }

  render(): JSX.Element {
    return <NbModel adapter={JupyterLabAppAdapter.create(this._app as JupyterLab)} />;
  }
}
