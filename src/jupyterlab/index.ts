import { JupyterFrontEnd, JupyterFrontEndPlugin } from '@jupyterlab/application';
import { ISettingRegistry } from '@jupyterlab/settingregistry';
import { MainAreaWidget, ICommandPalette } from '@jupyterlab/apputils';
import { ILauncher } from '@jupyterlab/launcher';
import icon from '@datalayer/icons-react/data2/SunIconLabIcon';
import docExtension, { IExampleDocTracker } from "./doc/index";
import { requestAPI } from './handler';
import { NbModelWidget } from './widget';

import '../../style/index.css';

/**
 * The command IDs used by the plugin.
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
  requires: [ICommandPalette, IExampleDocTracker],
  optional: [ISettingRegistry, ILauncher],
  activate: (
    app: JupyterFrontEnd,
    palette: ICommandPalette,
    exampleDocTracker: IExampleDocTracker,
    settingRegistry: ISettingRegistry | null,
    launcher: ILauncher
  ) => {
    const { commands } = app;
    console.log('---', exampleDocTracker);
    const command = CommandIDs.create;
    commands.addCommand(command, {
      caption: 'Show NbModel',
      label: 'NbModel',
      icon,
      execute: () => {
        const content = new NbModelWidget(app);
        const widget = new MainAreaWidget<NbModelWidget>({ content });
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
        rank: 1.3,
      });
    }
    console.log('JupyterLab plugin @datalayer/nbmodel is activated!');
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
    requestAPI<any>('config')
      .then(data => {
        console.log(data);
      })
      .catch(reason => {
        console.error(
          `Error while accessing the jupyter server extension.\n${reason}`
        );
      });
  }
};

export default [
  plugin,
  docExtension
];
