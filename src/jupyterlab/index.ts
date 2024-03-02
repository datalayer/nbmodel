import { JupyterFrontEnd, JupyterFrontEndPlugin, ILayoutRestorer } from '@jupyterlab/application';
import { MainAreaWidget, ICommandPalette, WidgetTracker } from '@jupyterlab/apputils';
import { ISettingRegistry } from '@jupyterlab/settingregistry';
import { ILauncher } from '@jupyterlab/launcher';
import icon from '@datalayer/icons-react/data2/WheelIconJupyterLab';
import docExtension, { INbModelPlaygroundTracker } from "./doc/index";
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
  requires: [ICommandPalette, INbModelPlaygroundTracker],
  optional: [ISettingRegistry, ILauncher, ILayoutRestorer],
  activate: (
    app: JupyterFrontEnd,
    palette: ICommandPalette,
    nbmodelPlaygroundTracker: INbModelPlaygroundTracker,
    settingRegistry?: ISettingRegistry,
    launcher?: ILauncher,
    restorer?: ILayoutRestorer,
  ) => {
    const { commands } = app;
    const command = CommandIDs.create;
    const tracker = new WidgetTracker<MainAreaWidget<NbModelWidget>>({
      namespace: 'nbmodel',
    });
    if (restorer) {
      void restorer.restore(tracker, {
        command,
        name: () => 'nbmodel',
      });
    }
    commands.addCommand(command, {
      caption: 'Show Jupyter NbModel',
      label: 'Jupyter NbModel',
      icon,
      execute: () => {
        const content = new NbModelWidget(app);
        const widget = new MainAreaWidget<NbModelWidget>({ content });
        widget.title.label = 'Jupyter NbModel';
        widget.title.icon = icon;
        app.shell.add(widget, 'main');
        tracker.add(widget);
      }
    });
    const category = 'Datalayer';
    palette.addItem({ command, category });
    const settingsUpdated = (settings: ISettingRegistry.ISettings) => {
      const showInLauncher = settings.get('showInLauncher').composite as boolean;
      if (launcher && showInLauncher) {
        launcher.add({
          command,
          category,
          rank: 1.1,
        });
      }
    };
    if (settingRegistry) {
      settingRegistry
        .load(plugin.id)
        .then(settings => {
          console.log(`${plugin.id} settings loaded:`, settings.composite);
          settingsUpdated(settings);
          settings.changed.connect(settingsUpdated);
        })
        .catch(reason => {
          console.error(`Failed to load settings for ${plugin.id}`, reason);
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
      }
    );
    console.log('JupyterLab plugin @datalayer/nbmodel:plugin is activated.');
  }
};

export default [
  plugin,
  docExtension
];
