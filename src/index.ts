import { JupyterFrontEnd, JupyterFrontEndPlugin } from '@jupyterlab/application';
import { ISettingRegistry } from '@jupyterlab/settingregistry';
import { MainAreaWidget, ICommandPalette } from '@jupyterlab/apputils';
import { ILauncher } from '@jupyterlab/launcher';
import icon from '@datalayer/icons-react/data1/DatalayerGreenIconLabIcon';
import { requestAPI } from './handler';
import { CounterWidget } from './widget';
import { connect } from './ws';

import '../style/index.css';

/**
 * The command IDs used by the nbmodel plugin.
 */
namespace CommandIDs {
  export const create = 'create-nbmodel-widget';
}

/**
 * Initialization data for the @datalayer/nbmodel extension.
 */
const plugin: JupyterFrontEndPlugin<void> = {
  id: '@datalayer/nbmodel:plugin',
  autoStart: true,
  requires: [ICommandPalette],
  optional: [ISettingRegistry, ILauncher],
  activate: (
    app: JupyterFrontEnd,
    palette: ICommandPalette,
    settingRegistry: ISettingRegistry | null,
    launcher: ILauncher | null
  ) => {
    const { commands } = app;
    const command = CommandIDs.create;
    commands.addCommand(command, {
      caption: 'Show NbModel',
      label: 'NbModel',
      icon,
      execute: () => {
        const content = new CounterWidget();
        const widget = new MainAreaWidget<CounterWidget>({ content });
        widget.title.label = 'NbModel';
        widget.title.icon = icon;
        app.shell.add(widget, 'main');
      }
    });
    const category = 'Datalayer';
    palette.addItem({ command, category });
    if (launcher) {
      launcher.add({
        command,
        category,
        rank: 2
      });
    }
    console.log('JupyterLab extension @datalayer/nbmodel is activated!');
    if (settingRegistry) {
      settingRegistry
        .load(plugin.id)
        .then(settings => {
          console.log('@datalayer/nbmodel settings loaded:', settings.composite);
        })
        .catch(reason => {
          console.error('Failed to load settings for @datalayer/nbmodel.', reason);
        });
    }
    connect('ws://localhost:8888/api/jupyter/nbmodel/echo', true);
    requestAPI<any>('get_config')
      .then(data => {
        console.log(data);
      })
      .catch(reason => {
        console.error(
          `The Jupyter Server extension nbmodel appears to be missing.\n${reason}`
        );
      });
  }
};

export default plugin;
