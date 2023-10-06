import { ICollaborativeDrive } from '@jupyter/docprovider';
import { JupyterFrontEnd, JupyterFrontEndPlugin, ILayoutRestorer } from '@jupyterlab/application';
import { WidgetTracker, IWidgetTracker } from '@jupyterlab/apputils';
import { Token } from '@lumino/coreutils';
import { ExampleWidgetFactory, ExampleDocModelFactory } from './factory';
import { ExampleDoc } from './model';
import { PlaygroundWidget } from './widget';

/**
 * The name of the factory that creates editor widgets.
 */
const FACTORY = 'Example Editor';

export type INbModelPlaygroundTracker = IWidgetTracker<PlaygroundWidget>;

// Export a token so other extensions can require it
export const INbModelPlaygroundTracker = new Token<INbModelPlaygroundTracker>(
  'INbModelPlayground:Tracker'
);

/**
 * Initialization data for the documents extension.
 */
const extension: JupyterFrontEndPlugin<INbModelPlaygroundTracker> = {
  id: '@datalayer/nbmodel:playground',
  description: 'JupyterLab extension for a nbmodel playground.',
  autoStart: true,
  requires: [ILayoutRestorer],
  optional: [ICollaborativeDrive],
  provides: INbModelPlaygroundTracker,
  activate: (
    app: JupyterFrontEnd,
    restorer: ILayoutRestorer,
    drive: ICollaborativeDrive | null
  ) => {
    const namespace = 'documents-example';
    const tracker = new WidgetTracker<PlaygroundWidget>({ namespace });
    if (restorer) {
      restorer.restore(tracker, {
        command: 'docmanager:open',
        args: widget => ({ path: widget.context.path, factory: FACTORY }),
        name: widget => widget.context.path
      });
    }
    app.docRegistry.addFileType({
      name: 'example',
      displayName: 'Example',
      mimeTypes: ['text/json', 'application/json'],
      extensions: ['.example'],
      fileFormat: 'text',
      contentType: 'exampledoc' as any
    });
    if (drive) {
      const sharedExampleFactory = () => {
        return ExampleDoc.create();
      };
      drive.sharedModelFactory.registerDocumentFactory(
        'exampledoc',
        sharedExampleFactory
      );
    }
    const modelFactory = new ExampleDocModelFactory();
    app.docRegistry.addModelFactory(modelFactory);
    const widgetFactory = new ExampleWidgetFactory({
      name: FACTORY,
      modelName: 'example-model',
      fileTypes: ['example'],
      defaultFor: ['example']
    });
    widgetFactory.widgetCreated.connect((sender, widget) => {
      widget.context.pathChanged.connect(() => {
        tracker.save(widget);
      });
      tracker.add(widget);
    });
    app.docRegistry.addWidgetFactory(widgetFactory);
    return tracker;
  }
};

export default extension;
